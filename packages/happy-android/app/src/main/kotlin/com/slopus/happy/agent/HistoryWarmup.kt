package com.slopus.happy.agent

import com.slopus.happy.conversation.Bootstrap
import com.slopus.happy.conversation.MessagesPage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject

/** One small batch per foreground connection. A prepared read has no Conversation, viewer,
 * read receipt, delivery queue or task mutations. Only an actual opener can claim it. */
internal class HistoryWarmup(
    private val feed: StateFlow<AgentFeed>,
    private val selected: () -> String?,
    private val cursor: () -> String?,
    private val eligible: (Target) -> Boolean,
    private val awaitIdle: suspend () -> Unit,
    private val idle: () -> Boolean,
    private val known: (Target) -> Boolean,
    private val request: suspend (Target) -> Pair<Bootstrap, MessagesPage>?,
    private val save: (Target, Bootstrap, MessagesPage) -> Unit,
    private val clock: () -> Long,
) {
    internal data class Target(
        val owner: String, val generation: Long, val grant: Long,
        val agent: String, val task: String, val activity: Long, val cursor: String,
    )
    private class Entry(val target: Target, val at: Long, val result: Deferred<Pair<Bootstrap, MessagesPage>?>)
    private val entries = mutableMapOf<String, Entry>()
    @Volatile var visible: List<String> = emptyList()

    @Synchronized
    fun clear() {
        entries.values.forEach { it.result.cancel() }
        entries.clear()
    }

    @Synchronized
    fun changed(event: AgentEvent) {
        if (entries.isEmpty()) return
        val task = event.data.string("taskId") ?: (event.data["membership"] as? JsonObject)?.string("taskId")
            ?: (event.data["task"] as? JsonObject)?.string("id")
        val agent = event.agentId
        when {
            event.type == "policies.changed" || event.type == "member.updated" || event.type.startsWith("team.") ||
                event.type.startsWith("role.") || event.type == "config.updated" || event.type == "skills.updated" ||
                event.type == "plugins.changed" -> clear()
            agent != null -> entries.remove(agent)?.result?.cancel()
            task != null -> entries.values.firstOrNull { it.target.task == task }?.let { entries.remove(it.target.agent)?.result?.cancel() }
        }
    }

    /** A different tap cancels the optional transfer. A matching tap may use it, but never
     * waits for a slow background connection to time out. */
    @Synchronized
    fun opening(agent: String): Boolean {
        entries.values.filter { it.target.agent != agent && !it.result.isCompleted }.forEach {
            entries.remove(it.target.agent)
            it.result.cancel()
        }
        return agent in entries
    }

    @Synchronized
    fun owns(target: Target) = entries[target.agent]?.target === target

    suspend fun take(agent: String): Pair<Bootstrap, MessagesPage>? {
        val entry = synchronized(this) { entries[agent] } ?: return null
        val result = try {
            // Budget from dispatch, not the tap. A healthy high-latency request may
            // finish, and a transfer already stalled for this long gets no more time.
            if (entry.result.isCompleted) entry.result.await()
            else withTimeoutOrNull(TAP_WINDOW - (clock() - entry.at)) { entry.result.await() }
        } catch (e: CancellationException) {
            currentCoroutineContext().ensureActive()
            null
        }
        return synchronized(this) {
            if (!entries.remove(agent, entry)) return@synchronized null
            entry.result.cancel()
            result?.takeIf { selected() == agent && eligible(entry.target) && clock() - entry.at in 0 until FRESH }
        }
    }

    suspend fun fill(owner: String, generation: Long, grant: Long, started: () -> Unit) = coroutineScope {
        feed.first { it.rows.any { row -> row is AgentFeedRow.Conversation && row.taskId != null } }
        // Let the first frame and explicit navigation go first, including on a warm return.
        delay(SETTLE)
        awaitIdle()
        val current = selected()
        val recent = feed.value.rows.asSequence().filterIsInstance<AgentFeedRow.Conversation>()
            .filterNot { it.agentId == current }
            .filter { it.taskId != null && !it.draft && it.parentId == null && it.content == null && !it.working }
        val shown = visible.toSet()
        val visibleRows = if (shown.isEmpty()) emptySequence() else recent.filter { it.agentId in shown }
        for (row in (visibleRows + recent).distinctBy { it.agentId }.take(LIMIT)) {
            val start = cursor()?.takeIf { it.isNotBlank() } ?: break
            val target = Target(owner, generation, grant, row.agentId, row.taskId ?: continue, row.activityAt, start)
            if (!idle()) break
            if (row.agentId == selected() || !eligible(target) || known(target)) continue
            val work = async(start = CoroutineStart.LAZY) {
                try {
                    withTimeoutOrNull(READ_LIMIT) {
                        if (!idle() || !eligible(target)) return@withTimeoutOrNull null
                        request(target)?.takeIf { (agent, page) ->
                            agent.cursor.orEmpty() >= target.cursor && page.cursor.orEmpty() >= target.cursor
                        }
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // A speculative miss must never affect the link or start a retry loop.
                    null
                }
            }
            val entry = Entry(target, clock(), work)
            synchronized(this@HistoryWarmup) { entries[target.agent] = entry }
            started()
            work.start()
            work.join()
            val result = if (work.isCancelled) null else work.await()
            if (result == null) {
                synchronized(this@HistoryWarmup) { entries.remove(target.agent, entry) }
                break
            }
            if (owns(target) && eligible(target)) {
                save(target, result.first, result.second)
            }
            delay(BETWEEN)
        }
        // Drop completed pages even on a long foreground session without a tap.
        delay(FRESH)
    }

    companion object {
        private const val LIMIT = 3
        private const val SETTLE = 700L
        private const val BETWEEN = 250L
        private const val READ_LIMIT = 4_000L
        private const val TAP_WINDOW = 240L
        const val FRESH = 60_000L
    }
}
